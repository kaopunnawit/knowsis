import { Flag, JobEvent, MDCU_MEDICINE, Review, SpecialtyProfile } from '@knowsis/core';
import { CheckedVerdict, factcheckReport, standInFlagsHigh } from '@knowsis/factcheck';
import { z } from 'zod';
import { PlacedHook } from './hooks.ts';
import { SummaryPages, TopicPage } from './pages.ts';
import { PaperFile, PaperReport, PoolItem } from './papers.ts';
import { TopicPlan } from './plan.ts';
import { LectureSource, Numbering } from './source.ts';
import { stoppedField } from '../halt.ts';
import { spentField } from '../spent.ts';
import { PlacedStation } from './spots.ts';

// A Handout Job as it is saved, and what it waits for, apart from the Stage code in job.ts: a list of Jobs reads these
// without loading the runners or the Engines (#361).

/** The eight Stages of Handout ProMax, in order. A Stage runs only when every Stage before it is done. */
export const STAGES = ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck', 'review', 'export'] as const;
export type Stage = (typeof STAGES)[number];

/** The Stages a runner in job.ts runs, in order; review and export are a person's. */
export const RUN_STAGES = ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck'] as const satisfies readonly Stage[];
export type RunStage = (typeof RUN_STAGES)[number];

/** A rule check that still fails after the model's repairs. Each becomes a Flag for the person to review (#6). */
export const Issue = z.object({ stage: z.enum(STAGES), topic: z.number().int().optional(), message: z.string().min(1) });
export type Issue = z.infer<typeof Issue>;

/**
 * The study page's link and the Drive folder's open in a new tab, so only web links count (a ZIP from someone else can
 * say anything). The Publish form once saved any Drive link the browser called a URL, so one that is not a web link is
 * dropped, never a reason to lose the Job.
 */
export const WebUrl = z.url({ protocol: /^https?$/ });

export const HandoutJob = z.object({
  id: z.string().min(1),
  kind: z.literal('handout'),
  title: z.string().min(1),
  createdAt: z.iso.datetime(),
  /** A subject id from the Job's profile, which sets the accent colour; none or an unknown id means neutral slate. */
  subject: z.string().optional(),
  /** The id of the block of lectures queued together; none for a Job made on its own and for any Job saved before batches. */
  batch: z.string().min(1).optional(),
  /** The id of the Job whose stored files hold this Job's past-paper pages: the first Job of its block, which read them for all. None when the Job holds its own, as a Job made on its own and any Job saved before this do. */
  papersAt: z.string().min(1).optional(),
  /** The Specialty profile this Job was made with, kept whole so the Job renders the same wherever it is opened. Older Jobs are MDCU medicine. */
  profile: SpecialtyProfile.default(MDCU_MEDICINE),
  source: LectureSource,
  done: z.array(z.enum(STAGES)),
  /** Milliseconds of work per Stage, added up across turns; waiting for a person is not in it. A Job saved before this has none. */
  spent: spentField(STAGES),
  stopped: stoppedField,
  numbering: Numbering.optional(),
  plan: TopicPlan.optional(),
  /** Past papers and answer keys the person uploaded, with their text layers. */
  papers: z.array(PaperFile).default([]),
  pool: z.array(PoolItem).default([]),
  paperReport: PaperReport.optional(),
  /** The spot-test stations that this lecture's topics teach. */
  spots: z.array(PlacedStation).default([]),
  /** The ids of stations that would squeeze their topic's page, so they print on the Spot review pages. */
  spotReview: z.array(z.string()).default([]),
  /** One entry per plan topic; null until that topic's page is written, so a reload resumes mid-Stage. */
  pages: z.array(TopicPage.nullable()).default([]),
  // The writer must return one or two summary pages; a Job holds none until the pages Stage writes them.
  summaries: z.array(SummaryPages.shape.pages.element).default([]),
  hooks: z.array(PlacedHook).default([]),
  issues: z.array(Issue).default([]),
  verdicts: z.array(CheckedVerdict).default([]),
  log: z.array(JobEvent).default([]),
  flags: z.array(Flag).default([]),
  reviews: z.array(Review).default([]),
  /** Where the study page went live, and the block's Drive folder if given: the cover's QR codes. */
  published: z.object({ url: WebUrl, drive: WebUrl.optional().catch(undefined), at: z.iso.datetime() }).optional(),
}).overwrite(standInFlagsHigh);
export type HandoutJob = z.infer<typeof HandoutJob>;

/** A Job with the page images its fact-check reads (1024 px JPEG, base64, by PDF page), as the Review screen downloads it. */
export const JobFile = z.object({ version: z.literal(1), job: HandoutJob, images: z.record(z.string(), z.string()) });
export type JobFile = z.infer<typeof JobFile>;

/** The next Stage to run, or undefined when every Stage that exists so far is done. */
export function nextStage(job: HandoutJob): RunStage | undefined {
  return RUN_STAGES.find((stage) => !job.done.includes(stage));
}

const PLAN_APPROVED = 'Topic plan approved by the tutor.';
/** What `waitingFor` says of a Job whose topic plan nobody has approved yet. */
export const PLAN_WAIT = 'approve the topic plan';
const planApproved = (job: HandoutJob) => job.done.includes('papers') || job.log.some((e) => e.stage === 'plan' && e.message === PLAN_APPROVED);

/** The Job with a log note that a person has looked at its topic plan and let the pages be written. */
export const approvePlan = (job: HandoutJob, now = new Date()): HandoutJob => ({
  ...job,
  log: [...job.log, { at: now.toISOString(), stage: 'plan', kind: 'note', message: PLAN_APPROVED }],
});

/**
 * What a Job waits for a person to do, or undefined when a runner can go on with it: the topic plan before any page is
 * written, then the Review of its Flags. Each Job answers for itself, so a batch approves nothing as a whole.
 */
export function waitingFor(job: HandoutJob): string | undefined {
  if (!nextStage(job)) {
    const { open } = factcheckReport(job.verdicts, job.flags, job.reviews);
    return open ? `review ${open} flag${open === 1 ? '' : 's'}` : 'publish it';
  }
  return job.done.includes('plan') && !planApproved(job) ? PLAN_WAIT : undefined;
}
