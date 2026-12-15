import type { VerifierFamily } from '@knowsis/ai/catalog';
import type { SpecialtyProfile } from '@knowsis/core';
import { type HandoutJob, type LectureSource, PLAN_WAIT, type Stage, approvePlan, newHandoutJob, nextStage, runHandout, waitingFor } from '@knowsis/pipelines';
import { reactive, ref } from 'vue';
import { gateway } from './ai.ts';
import { DRAMAS } from './dramas.ts';
import { errorText, isOutOfSpace } from './errors.ts';
import { current, live } from './handout-live.ts';
import { pictures } from './job-zip.ts';
import { discardFiles, fileBytes, fileUrl, listJobs, loadJob, putFile, saveJob, updateJob } from './jobs.ts';
import { measureHandout } from './measure.ts';
import { notifyBlockEnded, notifyRunEnded } from './notify.ts';
import { readPaperFiles } from './papers.ts';
import { renderPdf } from './pdf.ts';
import { type Halt, haltRun, holdLock, readDone, tryLock, unstopped } from './runs.ts';
import { type Sample, loadSample } from './samples.ts';
import { JOB_ROOM, claimRoom, ensureRoom } from './storage.ts';
import { stoppedByYou } from './status.ts';

/** The Fact-check Stage's line, by what Knowsis knows of the verifier's family, as Connections shows it. */
export const FACTCHECK_TEXT: Record<VerifierFamily, string> = {
  other: 'A model from another family checks every claim blind',
  same: 'A model from the writer’s own family checks every claim blind',
  unknown: 'The verifier checks every claim blind',
};
export const STAGE_TEXT: Record<Stage, [string, string]> = {
  inventory: ['Inventory and numbering', 'Printed slide numbers read from page images'],
  plan: ['Topic plan', 'Topics in the lecturer’s order, skipped pages with reasons'],
  papers: ['Past-paper pool', 'Items on this lecture, repeats merged across years'],
  pages: ['Pages', 'Cited bullets, tape targets, items and a hook'],
  build: ['Build and check', 'Page fit, diagrams and equations'],
  factcheck: ['Fact-check', FACTCHECK_TEXT.unknown],
  review: ['Review', 'You approve, edit or reject each flag'],
  export: ['Export', 'GoodNotes PDF and study page'],
};

/** The step in flight, and the fraction done when the step knows it. */
export type Progress = (text: string, fraction?: number) => void;

type HandoutOptions = { subject?: string; profile: SpecialtyProfile; papers: File[] };

/**
 * Stores the lecture's and the papers' page images in this browser and saves the new Job, unless `run` is halted first: then no Job
 * is saved. A read that ends in no saved Job, stopped or failed, keeps none of the files it stored.
 */
async function startHandout(
  id: string,
  file: File,
  options: HandoutOptions & { batch?: string; heldBy?: HandoutJob },
  progress: Progress,
  run: Run,
): Promise<HandoutJob> {
  try {
    progress(`Reading ${file.name}`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pages = await renderPdf(bytes, (done, total) => progress(`Rendering page ${done} of ${total}`, done / total), run.halt?.signal);
    await putFile(`pdf:${id}`, bytes);
    for (const p of pages) {
      await putFile(`full:${id}:${p.info.page}`, p.full);
      await putFile(`view:${id}:${p.info.page}`, p.view);
    }
    const papers = options.heldBy?.papers ?? (await readPaperFiles(id, options.papers, progress, options.profile.exam, run.halt?.signal));
    const source: LectureSource = { id, name: file.name, pageCount: pages.length, pages: pages.map((p) => p.info) };
    const job = newHandoutJob(id, source, { ...(options.subject ? { subject: options.subject } : {}), profile: options.profile, papers, ...(options.batch ? { batch: options.batch } : {}), ...(options.heldBy ? { papersAt: options.heldBy.id } : {}) });
    readDone(run);
    await saveJob(job);
    return job;
  } catch (e) {
    await discardFiles(id).catch(() => undefined);
    throw e;
  }
}

/**
 * Reads a lecture or a sample into a new Job and runs the Job's first turn, as one run in `live` from the first step on.
 * `show` gets the Job once it is saved and each state of it the turn saves. A Stop during the read makes no Job.
 */
export async function makeHandout(lecture: File | Sample, options: HandoutOptions, show: (job: HandoutJob) => void): Promise<JobRunResult> {
  const [id, run] = newRun(lecture instanceof File ? `Reading ${lecture.name}` : `Loading the ${lecture.label} sample…`);
  try {
    const file = lecture instanceof File ? lecture : await loadSample(lecture);
    run.step = `Reading ${file.name}`;
    await claimRoom([file], options.papers);
    run.job = await startHandout(id, file, options, (text, fraction) => Object.assign(run, { step: text, fraction }), run);
    // The pages read are not the Job's first Stage.
    run.fraction = undefined;
    show(run.job);
    return await runJob(id, { show });
  } catch (e) {
    // A read the person stopped is no failure: it made no Job, and its files are gone.
    if (run.halt?.signal.aborted) return { status: 'unread', job: undefined };
    // The turn keeps why on the run it took over; a read that fails, or a turn that never starts, ends this one with why.
    if (live[id] === run) run.error = errorText(e, 'Starting the handout');
    throw e;
  } finally {
    if (live[id] === run) Object.assign(run, { step: undefined, fraction: undefined });
  }
}

/** Runs the Job's remaining Stages with this browser's models and files. `show` gets each state of the Job just before it is saved. */
async function runStages(job: HandoutJob, ui: { progress: Progress; show: (job: HandoutJob) => void; signal: AbortSignal }, until?: Stage): Promise<HandoutJob> {
  const id = job.id;
  const urls = await pageUrls(job);
  return runHandout(job, {
    gateway: await gateway(),
    pdf: () => fileBytes(`pdf:${id}`),
    image: (page, size = 'view') => fileBytes(`${size}:${id}:${page}`),
    dramas: DRAMAS,
    paperImage: (fileId, page) => fileBytes(`paper:${job.papersAt ?? id}:${fileId}:${page}`),
    measure: (html) => measureHandout(html),
    imageUrl: (name) => urls.get(name),
    progress: ui.progress,
    signal: ui.signal,
    save: async (j) => {
      ui.show(j);
      await updateJob(j);
    },
  }, until);
}

/** Blob URLs for the 1600 px page images, made once per run so the preview and the fit check share them. */
const urlCache = new Map<string, Map<number | string, string>>();
export async function pageUrls(j: HandoutJob): Promise<Map<number | string, string>> {
  const cached = urlCache.get(j.id);
  if (cached) return cached;
  const urls = new Map<number | string, string>();
  for (const [name, key] of pictures(j)) {
    const url = await fileUrl(key);
    if (url) urls.set(name, url);
  }
  urlCache.set(j.id, urls);
  return urls;
}

export { current, live };
type Run = (typeof live)[string];
/** The handout this tab is reading or running, by Job id. One at a time: a sample asked for meanwhile is not started. */
export const inHand = (): [string, Run] | undefined => Object.entries(live).find(([, run]) => run.step !== undefined);
/** A new Job's run, from its first step: a lecture still being read is the handout in hand. */
function newRun(step: string): [string, Run] {
  const id = `h-${Date.now().toString(36)}`;
  live[id] = { step, halt: new AbortController() };
  return [id, live[id]!];
}
/** Counts the Jobs this tab's runner has finished its turn on, so a screen knows to read the saved Jobs again. */
export const turns = ref(0);
/** The batches this tab is running. */
export const running = reactive(new Set<string>());
/** The batches a person paused or stopped, and how: their runner starts no other Job, and the Library says which. */
const held = reactive(new Map<string, Halt>());
/** PDFs of the last queue that could not be read, with why; the rest were queued. */
export const unread = ref<string[]>([]);

/**
 * One Job per PDF, all with one batch id, each saved as it is read. A PDF that cannot be read is listed in `unread`, and the others go
 * on, unless the browser is out of space: then no other PDF is read either. A Stop ends the PDF in hand and reads no other: the Jobs
 * already saved stay, whole, and `stopped` says so. PDFs that will not fit are not read at all: this throws.
 */
export async function queueHandouts(files: File[], options: HandoutOptions): Promise<{ batch: string; stopped: boolean }> {
  const batch = `b-${Date.now().toString(36)}`;
  // The count takes as long as the files take to open, so the block's first run starts before it: the screen shows the block, and Stop works, from the click.
  const [first, counting] = newRun(`Counting the pages of ${files.length} PDFs…`);
  try {
    await claimRoom(files, options.papers, counting.halt?.signal);
  } catch (e) {
    delete live[first];
    if (counting.halt?.signal.aborted) return { batch, stopped: true };
    throw e;
  }
  unread.value = [];
  let stopped = false;
  // The first Job read stores the papers, and the Jobs after it use that copy. It is in use, so the Library will not delete it,
  // until the block is read: a Job saved with `papersAt` must not find the Job it names gone.
  let heldBy: HandoutJob | undefined;
  let keep: (() => void) | undefined;
  const reading = await holdLock(`knowsis-read-${batch}`);
  try {
    for (const [i, file] of files.entries()) {
      const [id, run] = i ? newRun(`${i + 1} of ${files.length}`) : [first, counting];
      // Until a Job holds the papers, each is in use from before it is saved.
      let release = heldBy ? undefined : await holdLock(`knowsis-job-${id}`);
      try {
        const job = await startHandout(id, file, { ...options, batch, ...(heldBy ? { heldBy } : {}) }, (text, fraction) => Object.assign(run, { step: `${i + 1} of ${files.length}: ${text}`, fraction }), run);
        // This Job holds the papers: its lock is kept to the end of the block.
        if (!heldBy && job.papers.length) [heldBy, keep, release] = [job, release, undefined];
      } catch (e) {
        if (run.halt?.signal.aborted) {
          stopped = true;
          break;
        }
        unread.value = [...unread.value, `${file.name} (${errorText(e, 'Reading the PDF')})`];
        if (isOutOfSpace(e)) {
          // Each PDF after this one would be drawn for nothing.
          unread.value = [...unread.value, ...files.slice(i + 1).map((f) => `${f.name} (not read)`)];
          break;
        }
      } finally {
        // Queued, not running: the batch's runner starts its turn.
        delete live[id];
        release?.();
      }
    }
  } finally {
    keep?.();
    reading();
  }
  return { batch, stopped };
}

const rerun = new Set<string>();

/** Whether the Job holds its block's papers and the block's PDFs are still being read, in this tab or another: until then it is in use, though nothing runs it. Any other Job in use is running. */
export const beingRead = async (job: HandoutJob | undefined): Promise<boolean> => job?.batch !== undefined && job.papers.length > 0 && !job.papersAt && (await tryLock(`knowsis-read-${job.batch}`, async () => undefined)).locked;

export async function lockedNotice(id: string, job: HandoutJob | undefined): Promise<string> {
  if (live[id]?.step !== undefined) return 'This handout is already running in this tab.';
  return (await beingRead(job))
    ? 'This handout is in a block that is still being read, in this tab or another. Wait until the block is read, then try again.'
    : 'This handout is already running in another tab of Knowsis.';
}

/** `unread` is a lecture whose read the person stopped, so no Job was made. */
export type JobRunResult = { status: 'done' | Halt; job: HandoutJob } | { status: 'locked' | 'skipped' | 'unread'; job: HandoutJob | undefined };

/** Runs a Job under its per-Job Web Lock, reading the fresh Job from IndexedDB inside the lock so no Stage runs twice. */
export async function runJob(
  id: string,
  options: { show?: (job: HandoutJob) => void; stopAtWait?: boolean } = {},
): Promise<JobRunResult> {
  const attempt = await tryLock(`knowsis-job-${id}`, async (): Promise<JobRunResult> => {
    let fresh = await loadJob(id);
    // A batch runs no Job the person stopped, nor any Job once the person halted it, even while this lock and read waited. The person's own run starts it.
    if (!fresh || (options.stopAtWait && (waitingFor(fresh) || stoppedByYou(fresh) || held.has(fresh.batch ?? '')))) return { status: 'skipped', job: fresh };
    if (!nextStage(fresh)) {
      options.show?.(fresh);
      return { status: 'skipped', job: fresh };
    }
    const until: Stage | undefined = options.stopAtWait && !fresh.done.includes('plan') ? 'plan' : undefined;
    const halt = new AbortController();
    live[id] = { job: fresh, step: '', halt };
    const entry = live[id]!;
    options.show?.(fresh);
    try {
      await ensureRoom(JOB_ROOM, 'to save this handout’s work', 'no model was asked');
      if (fresh.stopped) await updateJob((entry.job = fresh = unstopped(fresh)));
      const done = await runStages(
        fresh,
        {
          // A note with no fraction, such as a move to another model, keeps the bar where it is.
          progress: (text, fraction = entry.fraction) => Object.assign(entry, { step: text, fraction }),
          // A saved state ends the step in flight; a screen then names what comes next from the Job.
          show: (j) => {
            // A save that ends a Stage ends its step; a screen then names what comes next from the Job. A save inside a
            // Stage, such as a fact-check's after each part, keeps the step and how far it is.
            const ended = j.done.length > (entry.job?.done.length ?? 0);
            Object.assign(entry, { job: j, ...(ended ? { step: '', fraction: undefined } : {}) });
            options.show?.(j);
          },
          signal: halt.signal,
        },
        until,
      );
      entry.job = done;
      delete entry.why;
      return { status: 'done', job: done };
    } catch (e) {
      if (!halt.signal.aborted) {
        entry.error = errorText(e, 'Running the handout');
        throw e;
      }
      const why = entry.why ?? 'pause';
      if (why === 'stop') await updateJob((entry.job = { ...(entry.job ?? fresh), stopped: new Date().toISOString() }));
      options.show?.(entry.job ?? fresh);
      return { status: why, job: entry.job ?? fresh };
    } finally {
      Object.assign(entry, { step: undefined, fraction: undefined });
      turns.value++;
      // A queued block tells once, when its turn ends: see `runBatch`.
      if (!options.stopAtWait) notifyRunEnded(entry.job ?? fresh, entry);
    }
  });
  return attempt.locked ? { status: 'locked', job: await loadJob(id) } : attempt.value;
}

export type ApproveResult = 'approved' | 'stale' | 'locked';

/** Approves a Job's topic plan under its per-Job Web Lock after re-reading it from IndexedDB, so a stale tab cannot overwrite a newer Job. */
export async function approveJobPlan(id: string): Promise<ApproveResult> {
  const attempt = await tryLock(`knowsis-job-${id}`, async (): Promise<ApproveResult> => {
    const fresh = await loadJob(id);
    if (!fresh || waitingFor(fresh) !== PLAN_WAIT) return 'stale';
    await updateJob(approvePlan(fresh));
    return 'approved';
  });
  return attempt.locked ? 'locked' : attempt.value;
}

/**
 * Runs the batch one Job at a time: a new Job to its topic plan, an approved one on to the Review. A Job that fails is
 * marked and the next one runs. `resume` is the person's Resume the batch: it tries the marked ones again, and only it
 * runs a batch the person paused or stopped, an approved plan's included. Each Job takes its own Web Lock
 * (`knowsis-job-<id>`), and only one tab runs a batch (`knowsis-batch-<id>`).
 */
export async function runBatch(batch: string, resume = false): Promise<boolean> {
  const clearErrors = () => {
    if (resume) for (const entry of Object.values(live)) if (entry.job?.batch === batch) entry.error = undefined;
  };
  if (held.has(batch) && !resume) return true;
  if (running.has(batch)) {
    clearErrors();
    rerun.add(batch);
    return true;
  }
  const attempt = await tryLock(`knowsis-batch-${batch}`, async () => {
    running.add(batch);
    held.delete(batch);
    clearErrors();
    let worked = false;
    try {
      for (;;) {
        const jobs = (await listJobs())
          .filter((j) => j.batch === batch && !waitingFor(j) && !stoppedByYou(j) && !live[j.id]?.error)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        let ran = false;
        for (const candidate of jobs) {
          if (held.has(batch)) break;
          try {
            const { status } = await runJob(candidate.id, { stopAtWait: true });
            // A paused Job holds its batch, which would otherwise take it up again at once; a stopped one is passed over.
            if (status === 'pause' && !held.has(batch)) held.set(batch, status);
            if (status !== 'done') continue;
          } catch {
            // Marked on `live[id].error` by `runJob`; move on to the next Job.
          }
          ran = true;
          worked = true;
          break;
        }
        if (held.has(batch) || (!ran && !rerun.delete(batch))) break;
      }
    } finally {
      running.delete(batch);
      rerun.delete(batch);
      if (worked)
        void listJobs()
          .then((all) => notifyBlockEnded(batch, all.filter((j) => j.batch === batch).map((job) => ({ job, run: live[job.id] ?? {} }))))
          .catch(() => undefined);
    }
  });
  return !attempt.locked;
}

/** Halts a batch: the Job it runs is paused or stopped, and its runner starts no other until the person resumes it. As for one Job, a Stop wins over a Pause. */
export function haltBatch(batch: string, why: Halt): void {
  if (held.get(batch) === 'stop' || held.get(batch) === why) return;
  held.set(batch, why);
  for (const [id, entry] of Object.entries(live)) if (entry.job?.batch === batch) haltRun(id, why);
}
/** Where a batch stands for Pause and Stop, as `halting` says of one Job's turn. */
export const batchHalting = (batch: string): { running: boolean; why?: Halt } => ({ running: running.has(batch), ...(held.has(batch) ? { why: held.get(batch)! } : {}) });

/** One line for the Library: what a Job of a batch is doing, why it stopped, or what it waits for. */
export function stateLine(saved: HandoutJob): string {
  const entry = live[saved.id];
  const job = current(saved);
  const next = nextStage(job);
  const stage = STAGE_TEXT[next ?? 'review'][0];
  if (entry?.error) return `Stopped at ${stage}: ${entry.error}`;
  if (entry?.step !== undefined) return `Running: ${stage}${entry.step ? `, ${entry.step}` : ''}`;
  if (stoppedByYou(job)) return `Stopped by you: ${stage} is next`;
  const waits = waitingFor(job);
  return waits ? `Waiting for you to ${waits}` : `Queued: ${stage} is next`;
}
