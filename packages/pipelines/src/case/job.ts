import type { Gateway } from '@knowsis/ai/contract';
import { logAnswers } from '../handout/job.ts';
import { LectureSource } from '../handout/source.ts';
import { type Halt, halting } from '../halt.ts';
import { timeStage } from '../spent.ts';
import { factcheckCase } from './factcheck.ts';
import { CASE_STAGES, CaseJob, type CaseStage } from './schema.ts';
import { planCase, writeFlow, writeSlide } from './write.ts';

// The Job's schema is in schema.ts, which a list of Jobs imports without this Stage code.
export * from './schema.ts';

export interface CaseDeps extends Halt {
  gateway: Gateway;
  pdf: (sourceId: string) => Promise<Uint8Array>;
  image: (sourceId: string, page: number, size?: 'view' | 'full') => Promise<Uint8Array>;
  save: (job: CaseJob) => Promise<void>;
  progress?: (text: string, fraction?: number) => void;
  now?: () => Date;
}

/** A presenter's name, ID and group have no field here (they go on the PDF cover only), and a caller's extra fields are dropped. */
export function newCaseJob(id: string, sources: LectureSource[], { now, ...input }: { course: string; text: string; questions?: string; rules?: string; minutes?: number; now?: Date }): CaseJob {
  if (sources.some((s) => s.id === 'case')) throw new Error('A course file cannot be called "case": that id is the case itself.');
  return CaseJob.parse({ id, kind: 'case', createdAt: (now ?? new Date()).toISOString(), ...input, sources, done: [] });
}

/** A Stage's answers as log lines, each naming the unit it became: "web", "plan", "flow" or a slide's id, so the fact-check knows who wrote it. */
const logged = (job: CaseJob, stage: CaseStage, answers: Parameters<typeof logAnswers>[1], deps: CaseDeps, unit: string) => [...job.log, ...logAnswers('plan', answers, deps.now?.() ?? new Date(), unit).map((e) => ({ ...e, stage }))];
/** A slide's issues replace those of its last try. */
const issuesOf = (job: CaseJob, slide: string, problems: Array<{ severity: 'high' | 'medium'; message: string }>) => [...job.issues.filter((i) => i.slide !== slide), ...problems.map((p) => ({ slide, ...p }))];

const BROWSE =
  "You find credible web pages for a medical case presentation. Search the case's topic, then fetch each page you would cite: guidelines, review articles, standard textbooks and reputable medical sites. Open at most six. Only a page you fetch can be cited later, so never rely on a search snippet. Say in one line what you opened.";

const RUNNERS: Record<CaseStage, (job: CaseJob, deps: CaseDeps) => Promise<CaseJob>> = {
  async web(job, deps) {
    if (!deps.gateway.browse) return job;
    const content = [{ type: 'text' as const, text: `The case:\n${job.text}\n\nThe course files already given (look beyond them): ${job.sources.map((s) => s.name).join('; ')}` }];
    const answer = await deps.gateway.browse({ role: 'writer', task: 'case.web', system: BROWSE, content });
    return { ...job, opened: answer.data, log: logged(job, 'web', [answer], deps, 'web') };
  },
  async plan(job, deps) {
    const { plan, problems, answers } = await planCase(deps.gateway, job, deps);
    // The lede prints on the cover slide, so its issue is filed there.
    return { ...job, plan, slides: plan.slides.map(() => null), issues: issuesOf(job, 'cover', problems), log: logged(job, 'plan', answers, deps, 'plan') };
  },
  async flow(job, deps) {
    const { written, problems, answers } = await writeFlow(deps.gateway, job, deps);
    return { ...job, flow: written, issues: issuesOf(job, 'flow', problems), log: logged(job, 'flow', answers, deps, 'flow') };
  },
  async slides(job, deps) {
    let current = job;
    for (const [i, planned] of job.plan!.slides.entries()) {
      if (current.slides[i]) continue;
      deps.progress?.(`Writing slide ${planned.id}, ${i + 1} of ${job.plan!.slides.length}`, i / job.plan!.slides.length);
      const { written, problems, answers } = await writeSlide(deps.gateway, current, i, deps);
      current = { ...current, slides: current.slides.map((s, k) => (k === i ? written : s)), issues: issuesOf(current, planned.id, problems), log: logged(current, 'slides', answers, deps, planned.id) };
      await deps.save(current);
    }
    return current;
  },
  factcheck: factcheckCase,
};

export const nextCaseStage = (job: CaseJob) => CASE_STAGES.find((s) => !job.done.includes(s));

/** Runs the remaining Stages in order and saves after each one; stops after `until` when given. */
export async function runCase(job: CaseJob, given: CaseDeps, until?: CaseStage): Promise<CaseJob> {
  const deps = halting(given);
  let current = job;
  for (let stage = nextCaseStage(current); stage; stage = nextCaseStage(current)) {
    current = { ...(await timeStage(current, stage, deps, (d) => RUNNERS[stage](current, d))), done: [...current.done, stage] };
    await deps.save(current);
    if (stage === until) break;
  }
  return current;
}
