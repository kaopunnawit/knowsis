import { type Ref, computed, reactive, watch } from 'vue';
import { errorText } from './errors.ts';
import { live } from './handout-live.ts';
import type { AnyJob } from './job-zip.ts';
import { notifyRunEnded } from './notify.ts';
import { hasStageLeft, runShare } from './status.ts';

const held = new Set<string>();

/** Acquires an exclusive lock without waiting: Web Locks across tabs, or an in-memory set when Web Locks is absent. */
export async function tryLock<T>(name: string, run: () => Promise<T>): Promise<{ locked: true } | { locked: false; value: T }> {
  if (globalThis.navigator?.locks) {
    return navigator.locks.request(name, { ifAvailable: true }, async (lock) => (lock ? { locked: false as const, value: await run() } : { locked: true as const }));
  }
  if (held.has(name)) return { locked: true };
  held.add(name);
  try {
    return { locked: false, value: await run() };
  } finally {
    held.delete(name);
  }
}

/** Takes a lock at once and keeps it until the function returned is called, so a Job that only waits is as much in use as one that runs. */
export function holdLock(name: string): Promise<() => void> {
  return new Promise((taken) => {
    void tryLock(name, () => new Promise<void>((release) => taken(release))).then((attempt) => attempt.locked && taken(() => undefined));
  });
}

const queues = new Map<string, Promise<unknown>>();

/** Runs after every run that asked for `name` before it, waiting its turn: Web Locks across tabs, or a queue in this tab when Web Locks is absent. */
export async function inTurn<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request(name, run);
  const turn = (queues.get(name) ?? Promise.resolve()).then(run);
  queues.set(name, turn.catch(() => undefined));
  return turn;
}

/** Pause keeps a halted Job as it is; Stop marks it stopped by the person. */
export type Halt = 'pause' | 'stop';
/** What a turn that can be halted carries: its controller, and once halted, which button did it. */
export type Halting = { halt?: AbortController; why?: Halt };

/**
 * A deck, lecture, case or spot test this tab is making or has made, by Job id: its kind, its Job (unset while a new Job's files
 * are read), what it is doing and how far (`step` is unset once the turn ends), and why its last turn stopped (a new turn starts
 * without it). Gone after a restart.
 */
const runs = reactive<Record<string, { kind: string; job?: unknown; step?: string | undefined; fraction?: number | undefined; error?: string } & Halting>>({});

/** This tab's turn of a Job of any kind, the handouts' included. */
const turnOf = (id: string): (Halting & { step?: string | undefined }) | undefined => runs[id] ?? live[id];
/** Whether this tab is running a turn of the Job that Pause and Stop can halt. */
export const halts = (id: string): boolean => Boolean(turnOf(id)?.halt && turnOf(id)!.step !== undefined);
/** Where this tab's turn of a Job stands for Pause and Stop: whether it runs, and the halt pressed, which is ending while it runs and once it has ended is how it ended. */
export function halting(id: string): { running: boolean; why?: Halt } {
  const why = turnOf(id)?.halt && turnOf(id)!.why;
  return { running: halts(id), ...(why ? { why } : {}) };
}
/** Halts this tab's turn of a Job: the model call in flight is given up, and the turn ends without an error. A Stop pressed while a Pause ends wins; nothing undoes a Stop. */
export function haltRun(id: string, why: Halt): void {
  const turn = turnOf(id);
  if (!turn?.halt || turn.step === undefined || turn.why === 'stop' || turn.why === why) return;
  turn.why = why;
  turn.halt.abort();
}
/** The Job as a person's own turn starts it: a stop mark is theirs to clear. */
export function unstopped<J extends { stopped?: string | undefined }>(job: J): J {
  const { stopped: _, ...rest } = job;
  return rest as J;
}

/** A new Job's run from its first step, while its files are read, so a screen opened meanwhile finds it with `inHand`. Stop halts the read. */
export function newRun(id: string, kind: string, step: string) {
  runs[id] = { kind, step, fraction: 0, halt: new AbortController() };
  return runs[id]!;
}
/**
 * The end of a new Job's read, just before the Job is saved: a Stop pressed until now ends the read, and none after it
 * reaches a run that has a Job. That Job is saved whole, or not at all.
 */
export function readDone(run: Halting): void {
  run.halt?.signal.throwIfAborted();
  delete run.halt;
}
/** The id of a new Job of this kind whose files this tab is still reading. */
export const inHand = (kind: string) => Object.keys(runs).find((id) => runs[id]!.kind === kind && runs[id]!.step !== undefined && !runs[id]!.job);

/**
 * Keeps a screen on the run of the Job it shows, whichever screen started it: its step, its Job as it runs, and why it stopped.
 * `read` names a new Job the screen shows while its files are read, and then that Job.
 */
export function followRun<J extends { id: string }>(
  job: Ref<J | undefined>,
  busy: Ref<string | undefined>,
  progress: Ref<number>,
  error: Ref<string | undefined>,
  read: () => string | undefined = () => undefined,
) {
  const run = computed(() => {
    const id = read() ?? job.value?.id;
    return id === undefined ? undefined : runs[id];
  });
  watch(
    [run, () => run.value?.step, () => run.value?.fraction, () => run.value?.job],
    ([run]) => {
      busy.value = run?.step;
      if (!run) return;
      // A new Job's files are read before it has Stages; after that the bar is the whole Job's.
      progress.value = run.job ? runShare(run.job as AnyJob, run.fraction) : (run.fraction ?? 0);
      // A run that has ended keeps its last Job, which may have changed since, so the screen keeps the Job it loaded.
      if (run.step === undefined) error.value = run.error ?? error.value;
      else if (run.job) job.value = run.job as J;
    },
    { flush: 'sync' },
  );
}

/**
 * Runs a Job under its Web Lock from its last saved state, so neither a second click nor another tab repeats a Stage. Why a
 * turn stopped stays on its run. `stage` names the Stage a Job runs next: the step as each Stage begins, until the Stage
 * says more, as a Stage's first step can come only after its first model call.
 */
export async function runOnce<J extends { id: string; kind: string; done: readonly string[]; stopped?: string | undefined }>(
  id: string,
  store: { list: () => Promise<J[]>; save: (job: J) => Promise<void> },
  run: (job: J, report: { save: (job: J) => Promise<void>; progress: (step: string, fraction?: number) => void; signal: AbortSignal }) => Promise<J>,
  stage: (job: J) => string | undefined = () => undefined,
): Promise<void> {
  const attempt = await tryLock(`knowsis-job-${id}`, async () => {
    let job = (await store.list()).find((j) => j.id === id);
    if (!job) throw new Error('This is no longer saved in this browser.');
    const halt = new AbortController();
    runs[id] = { kind: job.kind, job, step: stage(job) ?? 'Starting…', fraction: 0, halt };
    const save = async (j: J) => {
      const before = (runs[id]!.job as J).done.length;
      runs[id]!.job = j;
      // A Stage has ended: the next one starts from none of it done, under its own name. After the last, the Job is whole.
      if (j.done.length > before) Object.assign(runs[id]!, { step: stage(j) ?? runs[id]!.step, fraction: undefined });
      await store.save(j);
    };
    try {
      if (job.stopped) await save((job = unstopped(job)));
      // A note with no fraction, such as a move to another model, keeps the bar where it is; no words are the Stage's own name.
      const progress = (step: string, fraction = runs[id]!.fraction) => Object.assign(runs[id]!, { step: step || (stage(runs[id]!.job as J) ?? runs[id]!.step), fraction });
      runs[id].job = await run(job, { save, progress, signal: halt.signal });
      // A run that finished in spite of a press was not halted.
      delete runs[id].why;
    } catch (e) {
      if (!halt.signal.aborted) runs[id]!.error = errorText(e, 'The run');
      // Stop marks a Job with a Stage left; one that ends a run of a finished Job, such as a lecture's handout check, marks nothing.
      else if (runs[id]!.why === 'stop' && hasStageLeft(runs[id]!.job as AnyJob)) await save({ ...(runs[id]!.job as J), stopped: new Date().toISOString() });
    } finally {
      runs[id]!.step = undefined;
      notifyRunEnded(runs[id]!.job as AnyJob, runs[id]!);
    }
  });
  if (attempt.locked) throw new Error('This is already running in another tab of Knowsis.');
}

/** The run records above, for a screen that only looks. */
export const tabRuns: Readonly<typeof runs> = runs;
