import { findModel } from '@knowsis/ai/catalog';
import type { Role } from '@knowsis/core';
import { jobNumbers } from '@knowsis/pipelines/jobs';
import type { AnyJob } from './job-zip.ts';
import { JOB_KIND } from './jobs.ts';
import { jobStatus } from './status.ts';

/** A model as a Job's log names it, "provider:model", by the catalog's label, else by its id. */
export const label = (named: string) => {
  const at = named.indexOf(':');
  return findModel({ provider: named.slice(0, at) as never, model: named.slice(at + 1) })?.label ?? named.slice(at + 1);
};

/** What a Role's requests are called, as in "3 writing requests". */
const ASKS: Record<Role, string> = { planner: 'planning', writer: 'writing', verifier: 'checking', transcriber: 'transcribing', vision: 'page-reading', coder: 'coding', fast: 'small' };
/** "GPT-6 Luna answered 3 writing requests for GPT-6.2 Sol, and 2 checking requests". */
const stoodInFor = ({ from, to, times }: ReturnType<typeof jobNumbers>['stoodIn'][number]) => {
  const asks = (Object.entries(times) as Array<[Role, number]>).map(([role, n], i) => `${n} ${ASKS[role]} request${n === 1 ? '' : 's'}${i ? '' : ` for ${label(from)}`}`);
  return `${label(to)} answered ${asks.length > 1 ? `${asks.slice(0, -1).join(', ')}, and ${asks.at(-1)}` : asks[0]}`;
};

/** The one line a finished Job shows: what it took, in the words of the issue, then each model that answered in place of a Role's own. */
export function numbersLine({ ms, checked, flags, cost, stoodIn }: ReturnType<typeof jobNumbers>): string {
  const price = cost.usd < 0.01 ? 'under $0.01' : `about $${cost.usd.toFixed(2)}`;
  return [
    ms === undefined ? undefined : ms < 60_000 ? 'Made in under a minute' : `Made in ${Math.round(ms / 60_000)} min`,
    checked === undefined ? undefined : `${checked} ${checked === 1 ? 'claim' : 'claims'} checked`,
    flags === 0 ? 'no Flags' : `${flags} ${flags === 1 ? 'Flag' : 'Flags'}`,
    cost.unpriced.length ? `cost unknown for ${cost.unpriced.join(', ')}` : cost.usd === 0 ? 'no model cost' : `${price} at list prices`,
    ...stoodIn.map(stoodInFor),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** One Job with no Stage left to run, as the line on Home counts it. A lecture counts no Claims. */
export type Made = { kind: AnyJob['kind']; checked: number | undefined; flags: number };

/** The Jobs of this browser that are made: no Stage left for the Studio to run, the rule of the line on a Job's own screen. */
export function madeJobs(jobs: AnyJob[]): Made[] {
  return jobs
    .filter((job) => ['review', 'done'].includes(jobStatus(job).state))
    .map((job) => ({ kind: job.kind, ...pick(job.kind === 'lecture' ? jobNumbers({ ...job, flags: job.lecture?.flags ?? [] }) : jobNumbers(job)) }));
}
const pick = ({ checked, flags }: ReturnType<typeof jobNumbers>) => ({ checked, flags });

/** The one line Home shows of what this browser has made: the Jobs by kind in the Library's words and order, then their Claims and Flags added up. */
export function madeLine(made: Made[]): string | undefined {
  if (!made.length) return undefined;
  const kinds = (Object.keys(JOB_KIND) as Array<Made['kind']>).flatMap((kind) => {
    const n = made.filter((m) => m.kind === kind).length;
    return n ? [`${n} ${JOB_KIND[kind].toLowerCase()}${n === 1 ? '' : 's'}`] : [];
  });
  const counted = made.flatMap((m) => (m.checked === undefined ? [] : [m.checked]));
  const checked = counted.reduce((sum, n) => sum + n, 0);
  const flags = made.reduce((sum, m) => sum + m.flags, 0);
  return [
    `Made in this browser: ${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0]}`,
    counted.length ? `${checked.toLocaleString('en-US')} ${checked === 1 ? 'claim' : 'claims'} checked` : undefined,
    flags === 0 ? 'no Flags' : `${flags.toLocaleString('en-US')} ${flags === 1 ? 'Flag' : 'Flags'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
