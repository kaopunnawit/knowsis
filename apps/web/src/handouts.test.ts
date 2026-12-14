import { type Flag, MDCU_MEDICINE, type Review } from '@knowsis/core';
import { type HandoutJob, type PaperFile, newHandoutJob } from '@knowsis/pipelines';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, HandoutJob>();
const heldLocks = new Set<string>();
/** Lock requests by name, and requests held until their promise settles, as a slow Web Lock request is. */
const asked: string[] = [];
const gates = new Map<string, Promise<void>>();
const runCalls: Array<{ id: string; done: HandoutJob['done']; until?: string | undefined }> = [];
const discarded: string[] = [];
/** Runs as a file is stored, so a test can make storing fail. */
let putImpl: ((key: string) => void) | undefined;
/** Runs as a new Job is saved, before it is stored: the moment a late Stop lands. */
let onSave: (() => void) | undefined;
let renderImpl: (bytes: Uint8Array, onPage: (done: number, total: number) => void, signal?: AbortSignal) => Promise<unknown[]> = async () => [];
let runImpl: (job: HandoutJob, save: (j: HandoutJob) => Promise<void>, until?: string, signal?: AbortSignal) => Promise<HandoutJob>;

const put = async (j: HandoutJob) => {
  store.set(j.id, JSON.parse(JSON.stringify(j)));
};

vi.mock('./jobs.ts', () => ({
  saveJob: async (j: HandoutJob) => (onSave?.(), put(j)),
  updateJob: put,
  loadJob: async (id: string) => {
    const j = store.get(id);
    return j ? (JSON.parse(JSON.stringify(j)) as HandoutJob) : undefined;
  },
  listJobs: async () => [...store.values()].map((j) => JSON.parse(JSON.stringify(j)) as HandoutJob),
  fileBytes: async () => new Uint8Array(),
  fileUrl: async () => undefined,
  putFile: async (key: string) => putImpl?.(key),
  discardFiles: async (id: string) => void discarded.push(id),
}));

vi.mock('./ai.ts', () => ({ gateway: async () => ({}) }));
vi.mock('./measure.ts', () => ({ measureHandout: async () => ({ overflow: [], diagramErrors: [] }) }));
/** Every PDF is one page, so a lecture's room is its bytes and a page. */
vi.mock('./pdf.ts', () => ({ renderPdf: (...args: Parameters<typeof renderImpl>) => renderImpl(...args), countPages: async (files: File[]) => files.map(() => 1) }));
/** The Job ids `readPaperFiles` was asked to store papers for, and the papers it read. */
const paperReads: string[] = [];
let paperFiles: PaperFile[] = [];
vi.mock('./papers.ts', () => ({ readPaperFiles: async (id: string) => (paperReads.push(id), paperFiles) }));

vi.mock('@knowsis/pipelines', async (actual) => {
  const real = await actual<typeof import('@knowsis/pipelines')>();
  return {
    ...real,
    runHandout: async (job: HandoutJob, deps: { save: (j: HandoutJob) => Promise<void>; signal?: AbortSignal }, until?: string) => {
      runCalls.push({ id: job.id, done: [...job.done], until });
      return runImpl(job, deps.save, until, deps.signal);
    },
  };
});

const { approveJobPlan, batchHalting, beingRead, haltBatch, live, lockedNotice, makeHandout, queueHandouts, runBatch, runJob, unread } = await import('./handouts.ts');
const { haltRun, tryLock } = await import('./runs.ts');
const { OUT_OF_SPACE } = await import('./errors.ts');

const makeJob = (id: string, overrides: Partial<HandoutJob> = {}): HandoutJob => ({
  ...newHandoutJob(id, { id, name: `${id}.pdf`, pageCount: 1, pages: [{ page: 1, text: 'Slide 1', landscape: true }] }, { batch: 'b-1' }),
  ...overrides,
});

const CHECKED: HandoutJob['done'] = ['inventory', 'plan', 'papers', 'pages', 'build', 'factcheck'];

function stubWebLocks(storage?: unknown) {
  vi.stubGlobal('navigator', {
    storage,
    locks: {
      request: async <T>(name: string, opts: { ifAvailable?: boolean }, cb: (lock: { name: string } | null) => Promise<T>) => {
        asked.push(name);
        await gates.get(name);
        if (opts.ifAvailable && heldLocks.has(name)) return cb(null);
        heldLocks.add(name);
        try {
          return await cb({ name });
        } finally {
          heldLocks.delete(name);
        }
      },
    },
  });
}

describe('per-Job lock and fresh IndexedDB reads in handouts.ts', () => {
  beforeEach(() => {
    store.clear();
    heldLocks.clear();
    runCalls.length = 0;
    for (const k of Object.keys(live)) delete live[k];
    stubWebLocks();
    runImpl = async (job, save, until) => {
      const done: HandoutJob['done'] = until === 'plan' ? ['inventory', 'plan'] : CHECKED;
      const next = { ...job, done };
      await save(next);
      return next;
    };
  });

  afterEach(() => vi.unstubAllGlobals());

  it('refuses a second concurrent runner on the same Job and makes zero model calls', async () => {
    store.set('h-1', makeJob('h-1', { done: [] }));
    let release!: () => void;
    const gate = new Promise<void>((ok) => (release = ok));
    runImpl = async (job, save) => {
      await gate;
      const next = { ...job, done: CHECKED };
      await save(next);
      return next;
    };

    const first = runJob('h-1');
    await vi.waitFor(() => expect(runCalls).toHaveLength(1));
    expect(heldLocks.has('knowsis-job-h-1')).toBe(true);

    const second = await runJob('h-1');
    expect(second.status).toBe('locked');
    expect(runCalls).toHaveLength(1);

    release();
    expect((await first).status).toBe('done');
    expect(heldLocks.has('knowsis-job-h-1')).toBe(false);
  });

  it('reads the fresh Job inside the lock and skips running when IndexedDB is already done', async () => {
    store.set('h-done', makeJob('h-done', { done: CHECKED }));
    const shown: HandoutJob[] = [];
    const res = await runJob('h-done', { show: (j) => shown.push(j) });
    expect(res.status).toBe('skipped');
    expect(runCalls).toHaveLength(0);
    expect(shown[0]?.done).toEqual(CHECKED);
  });

  it('runBatch skips a Job currently locked by another runner and still plans the next queued Job', async () => {
    store.set('h-1', makeJob('h-1', { createdAt: '2026-12-06T01:00:00.000Z', done: ['inventory', 'plan', 'papers'] }));
    store.set('h-2', makeJob('h-2', { createdAt: '2026-12-06T02:00:00.000Z', done: [] }));
    heldLocks.add('knowsis-job-h-1');

    const ok = await runBatch('b-1');
    expect(ok).toBe(true);
    expect(runCalls).toEqual([{ id: 'h-2', done: [], until: 'plan' }]);
    expect(store.get('h-2')?.done).toEqual(['inventory', 'plan']);
  });

  it('approveJobPlan approves a waiting plan, ignores a stale reviewed Job, and refuses a locked Job', async () => {
    const waiting = makeJob('h-wait', { done: ['inventory', 'plan'] });
    store.set('h-wait', waiting);
    expect(await approveJobPlan('h-wait')).toBe('approved');
    expect(store.get('h-wait')?.log.some((e) => e.stage === 'plan' && e.kind === 'note')).toBe(true);
    // Approving a second time is a no-op.
    expect(await approveJobPlan('h-wait')).toBe('stale');

    const flag: Flag = { id: 'f-1', origin: 'verifier', severity: 'high', kind: 'contradicted', message: 'Wrong.' };
    const review: Review = { flagId: 'f-1', decision: 'reject', reviewer: 'Tutor Ploy', at: '2026-12-06T05:00:00.000Z' };
    const reviewed = makeJob('h-rev', { done: CHECKED, flags: [flag], reviews: [review] });
    store.set('h-rev', reviewed);
    expect(await approveJobPlan('h-rev')).toBe('stale');
    expect(store.get('h-rev')?.reviews).toHaveLength(1);
    expect(store.get('h-rev')?.done).toEqual(CHECKED);

    store.set('h-lock', makeJob('h-lock', { done: ['inventory', 'plan'] }));
    heldLocks.add('knowsis-job-h-lock');
    expect(await approveJobPlan('h-lock')).toBe('locked');
    expect(store.get('h-lock')?.log).toHaveLength(0);
  });
});

describe('Pause and Stop on a handout and its batch', () => {
  /** A turn that, for the Jobs in `hold`, waits for its signal and rejects as the Pipeline does on a halt; the rest reach their plan. */
  const holding = (hold: string[]) => async (job: HandoutJob, save: (j: HandoutJob) => Promise<void>, _until?: string, signal?: AbortSignal) => {
    if (hold.includes(job.id)) await new Promise((_, halted) => signal!.addEventListener('abort', () => halted(signal!.reason)));
    const next = { ...job, done: ['inventory', 'plan'] as HandoutJob['done'] };
    await save(next);
    return next;
  };
  const queue = () => {
    store.set('h-1', makeJob('h-1', { createdAt: '2026-12-06T01:00:00.000Z' }));
    store.set('h-2', makeJob('h-2', { createdAt: '2026-12-06T02:00:00.000Z' }));
  };
  const started = (n: number) => vi.waitFor(() => expect(runCalls).toHaveLength(n));
  /** A turn that, for the Jobs in `hold`, waits for its signal and then for `end()` before it rejects, as a turn in the Build Stage or a stalled save does. */
  const slow = (hold: string[]) => {
    let end = () => {};
    const ended = new Promise<void>((go) => (end = go));
    const turn = async (job: HandoutJob, save: (j: HandoutJob) => Promise<void>, _until?: string, signal?: AbortSignal) => {
      if (hold.includes(job.id)) await new Promise((_, halted) => signal!.addEventListener('abort', () => void ended.then(() => halted(signal!.reason))));
      const next = { ...job, done: ['inventory', 'plan'] as HandoutJob['done'] };
      await save(next);
      return next;
    };
    return { turn, end: () => end() };
  };
  beforeEach(async () => {
    store.clear();
    heldLocks.clear();
    runCalls.length = 0;
    asked.length = 0;
    gates.clear();
    for (const k of Object.keys(live)) delete live[k];
    stubWebLocks();
    // The person's Resume the batch lifts a Pause or Stop an earlier test left on it; with no Job stored it runs nothing.
    await runBatch('b-1', true);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('Pause on a Job of a batch halts it with no error and no mark, and the batch starts no other Job', async () => {
    queue();
    runImpl = holding(['h-1']);
    const batch = runBatch('b-1');
    await started(1);
    haltRun('h-1', 'pause');
    await batch;
    expect(runCalls.map((c) => c.id)).toEqual(['h-1']);
    expect(live['h-1']!.error).toBeUndefined();
    expect(store.get('h-1')!.stopped).toBeUndefined();
  });

  it('Stop on a Job of a batch marks it stopped, the batch goes on to the next, and no batch runs it again', async () => {
    queue();
    runImpl = holding(['h-1']);
    const batch = runBatch('b-1');
    await started(1);
    haltRun('h-1', 'stop');
    await batch;
    expect(runCalls.map((c) => c.id)).toEqual(['h-1', 'h-2']);
    expect(store.get('h-1')!.stopped).toMatch(/^\d{4}-/);
    expect(live['h-1']!.error).toBeUndefined();

    store.set('h-2', makeJob('h-2', { done: [] }));
    runImpl = holding([]);
    await runBatch('b-1', true);
    expect(runCalls.map((c) => c.id)).toEqual(['h-1', 'h-2', 'h-2']);
    expect((await runJob('h-1', { stopAtWait: true })).status).toBe('skipped');
  });

  it("the batch's own Stop halts the Job it runs, marks it, and starts no other", async () => {
    queue();
    runImpl = holding(['h-1']);
    const batch = runBatch('b-1');
    await started(1);
    haltBatch('b-1', 'stop');
    await batch;
    expect(runCalls.map((c) => c.id)).toEqual(['h-1']);
    expect(store.get('h-1')!.stopped).toBeDefined();
    expect(store.get('h-2')!.stopped).toBeUndefined();
  });

  it('a Stop pressed while the Pause of a Job of a batch is ending wins: the Job is marked, and the batch goes on to the next', async () => {
    queue();
    const { turn, end } = slow(['h-1']);
    runImpl = turn;
    const batch = runBatch('b-1');
    await started(1);
    haltRun('h-1', 'pause');
    haltRun('h-1', 'stop');
    end();
    await batch;
    expect(store.get('h-1')!.stopped).toMatch(/^\d{4}-/);
    expect(runCalls.map((c) => c.id)).toEqual(['h-1', 'h-2']);
  });

  it("the batch's Stop pressed while its Pause is ending wins, and says so while it ends and once it has ended", async () => {
    queue();
    const { turn, end } = slow(['h-1']);
    runImpl = turn;
    const batch = runBatch('b-1');
    await started(1);
    haltBatch('b-1', 'pause');
    expect(batchHalting('b-1')).toEqual({ running: true, why: 'pause' });
    haltBatch('b-1', 'stop');
    haltBatch('b-1', 'pause');
    expect(batchHalting('b-1')).toEqual({ running: true, why: 'stop' });
    end();
    await batch;
    expect(store.get('h-1')!.stopped).toBeDefined();
    expect(runCalls.map((c) => c.id)).toEqual(['h-1']);
    expect(batchHalting('b-1')).toEqual({ running: false, why: 'stop' });
  });

  it.each(['pause', 'stop'] as const)('a batch %s pressed while its runner takes up its next Job halts it before that Job runs a Stage', async (why) => {
    queue();
    runImpl = holding([]);
    let grant = () => {};
    gates.set('knowsis-job-h-1', new Promise<void>((go) => (grant = go)));
    const batch = runBatch('b-1');
    await vi.waitFor(() => expect(asked).toContain('knowsis-job-h-1'));
    haltBatch('b-1', why);
    grant();
    await batch;
    expect(runCalls).toEqual([]);
    expect(store.get('h-1')!.done).toEqual([]);
    expect(batchHalting('b-1')).toEqual({ running: false, why });
  });

  /** A turn that takes a new Job to its topic plan and an approved one to the Review, as the batch's turns do. */
  const finishing = async (job: HandoutJob, save: (j: HandoutJob) => Promise<void>, until?: string) => {
    const next = { ...job, done: until === 'plan' ? (['inventory', 'plan'] as HandoutJob['done']) : CHECKED };
    await save(next);
    return next;
  };

  it.each(['pause', 'stop'] as const)('after a batch %s, approving a plan runs nothing, and only Resume the batch runs the batch again', async (why) => {
    queue();
    store.set('h-2', makeJob('h-2', { createdAt: '2026-12-06T02:00:00.000Z', done: ['inventory', 'plan'] }));
    runImpl = holding(['h-1']);
    const batch = runBatch('b-1');
    await started(1);
    haltBatch('b-1', why);
    await batch;
    runImpl = finishing;

    expect(await approveJobPlan('h-2')).toBe('approved');
    // What the Library's Approve plan does next.
    await runBatch('b-1');
    expect(runCalls.map((c) => c.id)).toEqual(['h-1']);
    expect(store.get('h-2')!.done).toEqual(['inventory', 'plan']);
    expect(batchHalting('b-1')).toEqual({ running: false, why });

    // Resume the batch: a paused Job is taken up again, a stopped one passed over, and the approved one runs.
    await runBatch('b-1', true);
    expect(runCalls.map((c) => c.id)).toEqual(why === 'pause' ? ['h-1', 'h-1', 'h-2'] : ['h-1', 'h-2']);
    expect(store.get('h-2')!.done).toEqual(CHECKED);
    expect(batchHalting('b-1')).toEqual({ running: false });
  });

  it('with no Pause or Stop, approving a plan runs the batch on, as before', async () => {
    store.set('h-2', makeJob('h-2', { done: ['inventory', 'plan'] }));
    runImpl = finishing;
    await runBatch('b-1');
    expect(runCalls).toEqual([]);
    expect(await approveJobPlan('h-2')).toBe('approved');
    await runBatch('b-1');
    expect(runCalls.map((c) => c.id)).toEqual(['h-2']);
    expect(store.get('h-2')!.done).toEqual(CHECKED);
  });

  it("the person's own run from the screen clears the mark and runs the Job", async () => {
    store.set('h-1', makeJob('h-1', { stopped: '2026-12-06T03:00:00.000Z' }));
    runImpl = holding([]);
    expect((await runJob('h-1')).status).toBe('done');
    expect(runCalls.map((c) => c.id)).toEqual(['h-1']);
    expect(store.get('h-1')!.stopped).toBeUndefined();
  });
});

// Stop (#421): reading PDFs into a new handout ends at the next page. The Job is saved only after every PDF is read, so a
// read that is stopped leaves no Job; the pages it stored are dropped, and no further PDF is read.
describe('reading lectures into new handouts the person stops', () => {
  const lecture = (name: string) => new File(['%PDF'], name, { type: 'application/pdf' });
  const options = { profile: MDCU_MEDICINE, papers: [] };
  const reading = () => Object.entries(live).find(([, run]) => run.step !== undefined && !run.job);
  /** Each PDF's read gives up its first page at once and waits for the test before its second: `go()` lets the oldest one on. */
  let read: string[];
  const gates: Array<() => void> = [];
  const go = () => gates.shift()?.();
  const pageByPage = () => {
    renderImpl = async (_bytes, onPage, signal) => {
      read.push('page');
      onPage(1, 2);
      await new Promise<void>((on) => gates.push(on));
      signal?.throwIfAborted();
      read.push('page');
      return [{ info: { page: 1, text: 'Heme', landscape: true }, full: new Blob(['f']), view: new Blob(['v']) }];
    };
  };

  beforeEach(() => {
    store.clear();
    discarded.length = 0;
    unread.value = [];
    for (const k of Object.keys(live)) delete live[k];
    stubWebLocks();
    read = [];
    gates.length = 0;
    runImpl = async (job) => job;
    pageByPage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    onSave = undefined;
  });

  it('Stop ends the read before its next page, saves no Job and drops the files it stored', async () => {
    const turn = makeHandout(lecture('Heme.pdf'), options, () => undefined);
    await vi.waitFor(() => expect(read).toEqual(['page']));
    const [id] = reading()!;
    haltRun(id, 'stop');
    go();
    expect(await turn).toEqual({ status: 'unread', job: undefined });
    expect(read).toEqual(['page']);
    expect(store.size).toBe(0);
    expect(discarded).toEqual([id]);
    expect(live[id]).toMatchObject({ step: undefined, why: 'stop' });
    expect(live[id]!.error).toBeUndefined();
  });

  it('a read that is not stopped saves its Job after the last page', async () => {
    const turn = makeHandout(lecture('Heme.pdf'), options, () => undefined);
    await vi.waitFor(() => expect(read).toEqual(['page']));
    go();
    const result = await turn;
    expect(result.status).toBe('done');
    expect(store.size).toBe(1);
    expect(discarded).toEqual([]);
  });

  it('Stop pressed after the last page is read, before the Job is saved, still saves no Job', async () => {
    renderImpl = async () => {
      haltRun(reading()![0], 'stop');
      return [{ info: { page: 1, text: 'Heme', landscape: true }, full: new Blob(['f']), view: new Blob(['v']) }];
    };
    expect(await makeHandout(lecture('Heme.pdf'), options, () => undefined)).toEqual({ status: 'unread', job: undefined });
    expect(store.size).toBe(0);
    expect(discarded).toHaveLength(1);
  });

  it('Stop pressed while the Job is being saved comes too late: the Job keeps its files, even when its first turn then fails', async () => {
    renderImpl = async () => [{ info: { page: 1, text: 'Heme', landscape: true }, full: new Blob(['f']), view: new Blob(['v']) }];
    onSave = () => haltRun(reading()![0], 'stop');
    runImpl = async () => {
      throw new Error('model down');
    };
    await expect(makeHandout(lecture('Heme.pdf'), options, () => undefined)).rejects.toThrow('model down');
    expect(store.size).toBe(1);
    expect(discarded).toEqual([]);
  });

  it('Stop on a block being queued reads no further PDF, and the Jobs already read stay whole', async () => {
    const files = [lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')];
    const queue = queueHandouts(files, options);
    await vi.waitFor(() => expect(read).toEqual(['page']));
    go();
    await vi.waitFor(() => expect(read).toHaveLength(3));
    const [id] = reading()!;
    haltRun(id, 'stop');
    go();
    // Given a moment, a queue that is still reading would have started the third PDF.
    await Promise.race([queue, new Promise((later) => setTimeout(later, 50))]);
    expect(read).toHaveLength(3);
    const { batch, stopped } = await queue;
    expect(stopped).toBe(true);
    expect([...store.values()].map((j) => [j.source.name, j.batch])).toEqual([['a.pdf', batch]]);
    expect(discarded).toEqual([id]);
    expect(unread.value).toEqual([]);
  });
});

// A browser with no room left: the read says so before it starts, or when storing fails, and leaves no file behind.
describe('reading lectures when the browser runs out of space', () => {
  const MB = 2 ** 20;
  const lecture = (name: string, mb = 0) => new File([new Uint8Array(mb * MB)], name, { type: 'application/pdf' });
  const options = { profile: MDCU_MEDICINE, papers: [] };
  const full = () => new DOMException('', 'QuotaExceededError');
  const room = (leftMb: number) => ({ estimate: async () => ({ quota: (100 + leftMb) * MB, usage: 100 * MB }), persist: async () => true });
  let rendered: string[];
  /** Each PDF is drawn as one page and stored as its pdf, full and view files. */
  const readsAs = (failOn?: { file: string; error: unknown }) => {
    // A Job's id is the time it was made: a PDF that is read in the same millisecond as the last one would share its id.
    renderImpl = async () => {
      rendered.push('pdf');
      await new Promise((later) => setTimeout(later, 2));
      return [{ info: { page: 1, text: 'Heme', landscape: true }, full: new Blob(['f']), view: new Blob(['v']) }];
    };
    putImpl = (key) => {
      if (failOn && live[key.split(':')[1]!]?.step?.includes(failOn.file)) throw failOn.error;
    };
  };

  beforeEach(() => {
    store.clear();
    discarded.length = 0;
    unread.value = [];
    rendered = [];
    for (const k of Object.keys(live)) delete live[k];
    stubWebLocks();
    runCalls.length = 0;
    paperReads.length = 0;
    paperFiles = [];
    runImpl = async (job) => job;
    readsAs();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    putImpl = undefined;
  });

  it('a block that will not fit queues nothing, reads nothing and says so', async () => {
    stubWebLocks(room(8));
    await expect(queueHandouts([lecture('a.pdf', 4), lecture('b.pdf', 4)], options)).rejects.toThrow(
      'Knowsis needs about 9 MB to read these files, but this browser has only 8 MB left for it, so nothing was read. Delete Jobs in the Library, free disk space, or queue fewer PDFs at a time, then try again.',
    );
    expect(rendered).toEqual([]);
    expect(store.size).toBe(0);
    expect(discarded).toEqual([]);
  });

  it('a lecture that will not fit is not read, and starts no handout', async () => {
    stubWebLocks(room(1));
    await expect(makeHandout(lecture('Heme.pdf', 4), options, () => undefined)).rejects.toThrow(/^Knowsis needs about 5 MB to read these files, but this browser has only 1 MB left for it, so nothing was read\. Delete Jobs in the Library, or free disk space, then try again\.$/);
    expect(rendered).toEqual([]);
    expect(store.size).toBe(0);
    expect(Object.values(live).filter((run) => run.error)).toHaveLength(1);
  });

  it('a block that fits queues every PDF, and asks the browser to keep its storage once', async () => {
    const persist = vi.fn(async () => false);
    stubWebLocks({ estimate: async () => ({ quota: 2 ** 30, usage: 0 }), persist });
    const { batch } = await queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], options);
    expect([...store.values()].map((j) => [j.source.name, j.batch])).toEqual([['a.pdf', batch], ['b.pdf', batch], ['c.pdf', batch]]);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('a PDF that cannot be stored drops its files, and no further PDF is read', async () => {
    readsAs({ file: 'b.pdf', error: full() });
    const { batch, stopped } = await queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], options);
    expect(stopped).toBe(false);
    expect([...store.values()].map((j) => [j.source.name, j.batch])).toEqual([['a.pdf', batch]]);
    expect(discarded).toHaveLength(1);
    expect(rendered).toHaveLength(2);
    expect(unread.value).toEqual([`b.pdf (${OUT_OF_SPACE})`, 'c.pdf (not read)']);
  });

  it('a PDF that cannot be read for another reason drops its files, says why, and the others go on', async () => {
    readsAs({ file: 'b.pdf', error: new Error('') });
    const { batch } = await queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], options);
    expect([...store.values()].map((j) => [j.source.name, j.batch])).toEqual([['a.pdf', batch], ['c.pdf', batch]]);
    expect(discarded).toHaveLength(1);
    expect(unread.value).toEqual(['b.pdf (Reading the PDF failed, and the browser gave no reason. Try again; if it fails again, try another browser.)']);
  });

  it('a lecture whose Job cannot be saved drops its files and tells why', async () => {
    readsAs({ file: 'Heme.pdf', error: full() });
    await expect(makeHandout(lecture('Heme.pdf'), options, () => undefined)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(store.size).toBe(0);
    expect(discarded).toHaveLength(1);
    expect(Object.values(live).map((run) => run.error)).toEqual([OUT_OF_SPACE]);
  });

  it('a Job that starts with no room to save its Stages asks no model, and says why', async () => {
    store.set('h-1', makeJob('h-1', { done: [] }));
    stubWebLocks(room(1));
    await expect(runJob('h-1')).rejects.toThrow(/^Knowsis needs about 2 MB to save this handout’s work, but this browser has only 1 MB left for it, so no model was asked/);
    expect(runCalls).toEqual([]);
    expect(live['h-1']!.error).toMatch(/so no model was asked/);
  });

  it('a Job whose results cannot be saved stops at its Stage and says the browser is out of space', async () => {
    store.set('h-1', makeJob('h-1', { done: [] }));
    runImpl = async () => {
      throw full();
    };
    await expect(runJob('h-1')).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(live['h-1']!.error).toBe(OUT_OF_SPACE);
  });

  it('stores the past papers of a block once, under its first Job, and the other Jobs name that Job', async () => {
    paperFiles = [{ id: 'p1', name: 'AC72.pdf', path: '', year: 'AC72', kind: 'paper', pages: [{ page: 1, text: 'one' }] }];
    const { batch } = await queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], { ...options, papers: [lecture('AC72.pdf')] });
    const jobs = [...store.values()];
    expect(paperReads).toHaveLength(1);
    expect(jobs.map((j) => [j.source.name, j.batch, j.papersAt, j.papers])).toEqual([
      ['a.pdf', batch, undefined, paperFiles],
      ['b.pdf', batch, jobs[0]!.id, paperFiles],
      ['c.pdf', batch, jobs[0]!.id, paperFiles],
    ]);
    expect(paperReads).toEqual([jobs[0]!.id]);
  });

  it('holds the papers in the first Job that is read, when an earlier PDF fails', async () => {
    paperFiles = [{ id: 'p1', name: 'AC72.pdf', path: '', year: 'AC72', kind: 'paper', pages: [{ page: 1, text: 'one' }] }];
    readsAs({ file: 'a.pdf', error: new Error('The PDF has no pages.') });
    await queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], { ...options, papers: [lecture('AC72.pdf')] });
    const jobs = [...store.values()];
    expect(jobs.map((j) => [j.source.name, j.papersAt])).toEqual([['b.pdf', undefined], ['c.pdf', jobs[0]!.id]]);
    expect(paperReads).toEqual([jobs[0]!.id]);
  });

  // The Library's Delete takes the Job's lock as a run does, so a Job whose lock is held cannot be deleted.
  describe('the Job that holds the papers of a block being read', () => {
    const inUse = async (id: string) => (await tryLock(`knowsis-job-${id}`, async () => undefined)).locked;
    const page = { info: { page: 1, text: 'Heme', landscape: true }, full: new Blob(['f']), view: new Blob(['v']) };
    const papers = { ...options, papers: [lecture('AC72.pdf')] };
    let release!: () => void;
    let reads: number;
    // A Job's id is the time it was made, so each read takes a moment.
    const tick = () => new Promise((later) => setTimeout(later, 2));
    beforeEach(() => {
      paperFiles = [{ id: 'p1', name: 'AC72.pdf', path: '', year: 'AC72', kind: 'paper', pages: [{ page: 1, text: 'one' }] }];
      reads = 0;
    });

    it('stays in use until the whole block is read, then the batch runs it', async () => {
      const gate = new Promise<void>((ok) => (release = ok));
      renderImpl = async () => {
        await (++reads === 2 ? gate : tick());
        return [page];
      };
      const queue = queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], papers);
      await vi.waitFor(() => expect(reads).toBe(2));
      const [holder] = [...store.keys()];
      expect(store.size).toBe(1);
      expect(await inUse(holder!)).toBe(true);
      release();
      const { batch } = await queue;
      expect(store.size).toBe(3);
      for (const id of store.keys()) expect(await inUse(id)).toBe(false);
      runImpl = async (job, save) => {
        const next = { ...job, done: ['inventory', 'plan'] as HandoutJob['done'] };
        await save(next);
        return next;
      };
      await runBatch(batch);
      expect(runCalls.map((call) => call.id)).toEqual([...store.keys()]);
    });

    it('says its block is still being read, not that it runs in another tab, until the whole block is read', async () => {
      const gate = new Promise<void>((ok) => (release = ok));
      renderImpl = async () => {
        await (++reads === 2 ? gate : tick());
        return [page];
      };
      const queue = queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], papers);
      await vi.waitFor(() => expect(reads).toBe(2));
      const [holder] = [...store.values()];
      expect(await inUse(holder!.id)).toBe(true);
      expect(await beingRead(holder)).toBe(true);
      expect(await lockedNotice(holder!.id, holder)).toBe('This handout is in a block that is still being read, in this tab or another. Wait until the block is read, then try again.');
      // A Job of the block that another tab runs is not the one the read holds, whatever the block is doing.
      const other = { ...holder!, id: 'other', papersAt: holder!.id };
      expect(await beingRead(other)).toBe(false);
      expect(await lockedNotice(other.id, other)).toBe('This handout is already running in another tab of Knowsis.');
      release();
      await queue;
      expect(await beingRead(holder)).toBe(false);
      expect(await lockedNotice(holder!.id, holder)).toBe('This handout is already running in another tab of Knowsis.');
      live[holder!.id] = { step: 'Pages' };
      expect(await lockedNotice(holder!.id, holder)).toBe('This handout is already running in this tab.');
    });

    it('is let go when a Stop ends the read', async () => {
      let heldAtStop = false;
      renderImpl = async () => {
        await tick();
        if (++reads === 2) {
          heldAtStop = await inUse([...store.keys()][0]!);
          haltRun(Object.keys(live)[0]!, 'stop');
          throw new Error('stopped');
        }
        return [page];
      };
      const { stopped } = await queueHandouts([lecture('a.pdf'), lecture('b.pdf'), lecture('c.pdf')], papers);
      expect(stopped).toBe(true);
      expect(heldAtStop).toBe(true);
      expect(store.size).toBe(1);
      expect(await inUse([...store.keys()][0]!)).toBe(false);
    });
  });

  it('keeps its papers in a lecture made on its own, and none are shared for a block with no papers', async () => {
    paperFiles = [{ id: 'p1', name: 'AC72.pdf', path: '', year: 'AC72', kind: 'paper', pages: [{ page: 1, text: 'one' }] }];
    await makeHandout(lecture('Heme.pdf'), { ...options, papers: [lecture('AC72.pdf')] }, () => undefined);
    expect([...store.values()].map((j) => j.papersAt)).toEqual([undefined]);
    store.clear();
    paperFiles = [];
    await queueHandouts([lecture('a.pdf'), lecture('b.pdf')], options);
    expect([...store.values()].map((j) => j.papersAt)).toEqual([undefined, undefined]);
  });

  it('counts the papers of a block once when it checks what the block needs', async () => {
    // Two 1 MB lectures of a page each and 1 MB of papers: 2.6 MB for the lectures and 2.1 MB for the papers, 4.7 MB stored. 4 MB is left.
    stubWebLocks(room(4));
    await expect(queueHandouts([lecture('a.pdf', 1), lecture('b.pdf', 1)], { ...options, papers: [lecture('AC72.pdf', 1)] })).rejects.toThrow(/^Knowsis needs about 5 MB to read these files, but this browser has only 4 MB left/);
    stubWebLocks(room(5));
    await expect(queueHandouts([lecture('a.pdf', 1), lecture('b.pdf', 1)], { ...options, papers: [lecture('AC72.pdf', 1)] })).resolves.toMatchObject({ stopped: false });
  });
});
