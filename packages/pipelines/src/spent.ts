import { type ModelChoice, listCost } from '@knowsis/ai/catalog';
import { GatewayError, type Moved } from '@knowsis/ai/contract';
import { type Flag, type JobEvent, type Review, type Role } from '@knowsis/core';
import { type CheckedVerdict, factcheckReport } from '@knowsis/factcheck';
import { z } from 'zod';

/** Milliseconds of work per Stage, added up across turns; waiting for a person is not in it. A Job saved before this has none. */
export const spentField = <S extends string>(stages: readonly [S, ...S[]]) =>
  z.partialRecord(z.enum(stages), z.number().int().nonnegative()).default({});

/**
 * Runs one Stage and stamps its time on the Job. Every save inside the Stage carries the time so far, so a turn that
 * ends partway keeps what it ran up to its last save, and a resumed turn adds to it. A request that got no answer still
 * cost what its models billed: their lines go on the Stage's last save before the error goes on.
 */
export async function timeStage<S extends string, J extends { spent: Partial<Record<S, number>>; log: JobEvent[] }, D extends { save: (job: J) => Promise<void>; now?: () => Date }>(
  job: J,
  stage: S,
  deps: D,
  run: (deps: D) => Promise<J>,
): Promise<J> {
  const clock = () => (deps.now?.() ?? new Date()).getTime();
  const began = clock();
  const had = job.spent[stage] ?? 0;
  const stamp = (j: J): J => ({ ...j, spent: { ...j.spent, [stage]: had + Math.max(0, clock() - began) } });
  let saved = job;
  try {
    return stamp(await run({ ...deps, save: (j) => deps.save(stamp((saved = j))) }));
  } catch (error) {
    const billed = error instanceof GatewayError && error.asked ? leftLines(error.asked, stage, new Date(clock()).toISOString()).filter((e) => e.tokens) : [];
    if (billed.length) await deps.save(stamp({ ...saved, log: [...saved.log, ...billed] }));
    throw error;
  }
}

const named = (c: ModelChoice) => `${c.provider}:${c.model}`;

/** The log lines of the models a request left (gateway.ts), each with what its asks cost, `from` the Role's own model. */
export const leftLines = ({ own, role, left }: Moved, stage: string, at: string, unit?: string): JobEvent[] =>
  left.map((m) => ({ at, stage, kind: 'fallback', message: m.note, model: named(m.from), from: named(own), role, ...(m.usage ? { tokens: m.usage } : {}), ...(unit ? { unit } : {}) }));

/**
 * What a finished Job took: time in Stages, claims checked (none for a Job without Verdicts), Flags raised, the model
 * calls at list prices, and each model that answered in place of a Role's own after a move (gateway.ts), how often for
 * each Role, in log order.
 */
export function jobNumbers(job: { spent: Partial<Record<string, number>>; verdicts?: CheckedVerdict[]; flags: Flag[]; reviews: Review[]; log: JobEvent[] }): {
  ms: number | undefined;
  checked: number | undefined;
  flags: number;
  cost: { usd: number; unpriced: string[] };
  stoodIn: Array<{ from: string; to: string; times: Partial<Record<Role, number>> }>;
} {
  const times = Object.values(job.spent);
  const { checked, flags } = factcheckReport(job.verdicts ?? [], job.flags, job.reviews);
  const stoodIn = new Map<string, { from: string; to: string; times: Partial<Record<Role, number>> }>();
  for (const { kind, from, model: to, role } of job.log) {
    if (kind !== 'call' || !from || !to || !role) continue;
    const pair = stoodIn.get(`${from} ${to}`) ?? { from, to, times: {} };
    stoodIn.set(`${from} ${to}`, { ...pair, times: { ...pair.times, [role]: (pair.times[role] ?? 0) + 1 } });
  }
  return { ms: times.length ? times.reduce<number>((sum, ms) => sum + (ms ?? 0), 0) : undefined, checked: job.verdicts && checked, flags, cost: listCost(job.log), stoodIn: [...stoodIn.values()] };
}
