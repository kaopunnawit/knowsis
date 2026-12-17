import { CaseJob, DeckJob, HandoutJob, LectureJob, SpotJob, Workspace } from '@knowsis/pipelines/jobs';
import { createStore, del, delMany, get, getMany, keys, promisifyRequest, set, setMany } from 'idb-keyval';
import { type Ref, onScopeDispose, ref, watchEffect } from 'vue';
import { AnyJob, MAX_BYTES, TOO_BIG, fileKeys, fileType, packJob, unpackJob } from './job-zip.ts';
import { inTurn, tryLock } from './runs.ts';

// Jobs, lecture PDFs and page images live in this browser's IndexedDB, never on a server.
const jobs = createStore('synapse-jobs', 'jobs');
const files = createStore('synapse-files', 'files');

/** Counts the Jobs this tab has saved, removed or imported, so a list of Jobs knows to read them again. */
export const stored = ref(0);

/** The Job the screen in view shows, which its address may not name: a Job made on another Job's screen leaves the address as it was. */
export const shown = ref<string>();
/** A Job's screen says which Job it shows, for as long as it is in view. */
export function showing(job: Readonly<Ref<{ id: string } | undefined>>): void {
  watchEffect(() => (shown.value = job.value?.id));
  onScopeDispose(() => (shown.value = undefined));
}

export async function saveJob(job: HandoutJob): Promise<void> {
  await set(job.id, JSON.parse(JSON.stringify(job)), jobs);
  stored.value++;
}

export async function loadJob(id: string): Promise<HandoutJob | undefined> {
  const raw = await get(id, jobs);
  const parsed = HandoutJob.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export async function listJobs(): Promise<HandoutJob[]> {
  const ids = (await keys(jobs)) as string[];
  const all = await Promise.all(ids.map(loadJob));
  return all.filter((j): j is HandoutJob => Boolean(j)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Stores a file as bytes: Safari Private Browsing refuses to store a Blob in IndexedDB. */
export const putFile = async (key: string, file: Blob | Uint8Array<ArrayBuffer>) => set(key, file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : file, files);

/** Removes every file stored under a Job's id, for a Job that was never saved: its read was stopped. A file's key is its kind, then the Job's id. */
export async function discardFiles(id: string): Promise<void> {
  await delMany((await keys(files)).filter((key) => String(key).split(':')[1] === id), files);
}

/** A stored file's bytes, also from the Blobs that earlier versions stored. */
async function storedBytes(key: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const file = (await get(key, files)) as Blob | Uint8Array<ArrayBuffer> | undefined;
  return file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : file;
}

export async function fileBytes(key: string): Promise<Uint8Array> {
  const bytes = await storedBytes(key);
  if (!bytes) throw new Error(`This Job's file ${key} is missing from this browser. Start the handout again.`);
  return bytes;
}

export async function fileUrl(key: string): Promise<string | undefined> {
  const bytes = await storedBytes(key);
  return bytes ? URL.createObjectURL(new Blob([bytes], { type: fileType(key) })) : undefined;
}

const lectures = createStore('synapse-lectures', 'lectures');

export async function saveLecture(job: LectureJob): Promise<void> {
  await set(job.id, JSON.parse(JSON.stringify(job)), lectures);
  stored.value++;
}

export async function listLectures(): Promise<LectureJob[]> {
  const ids = (await keys(lectures)) as string[];
  const all = await Promise.all(ids.map(async (id) => LectureJob.safeParse(await get(id, lectures))));
  return all.flatMap((r) => (r.success ? [r.data] : [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const decks = createStore('synapse-decks', 'decks');

export async function saveDeck(job: DeckJob): Promise<void> {
  await set(job.id, JSON.parse(JSON.stringify(job)), decks);
  stored.value++;
}

export async function listDecks(): Promise<DeckJob[]> {
  const ids = (await keys(decks)) as string[];
  const all = await Promise.all(ids.map(async (id) => DeckJob.safeParse(await get(id, decks))));
  return all.flatMap((r) => (r.success ? [r.data] : [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const playground = createStore('synapse-playground', 'workspaces');

export async function saveWorkspace(ws: Workspace): Promise<void> {
  await set(ws.id, JSON.parse(JSON.stringify(ws)), playground);
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const ids = (await keys(playground)) as string[];
  const all = await Promise.all(ids.map(async (id) => Workspace.safeParse(await get(id, playground))));
  return all.flatMap((r) => (r.success ? [r.data] : [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const cases = createStore('knowsis-cases', 'cases');

export async function saveCase(job: CaseJob): Promise<void> {
  await set(job.id, JSON.parse(JSON.stringify(job)), cases);
  stored.value++;
}

export async function listCases(): Promise<CaseJob[]> {
  const ids = (await keys(cases)) as string[];
  const all = await Promise.all(ids.map(async (id) => CaseJob.safeParse(await get(id, cases))));
  return all.flatMap((r) => (r.success ? [r.data] : [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const spots = createStore('knowsis-spots', 'spots');

export async function saveSpot(job: SpotJob): Promise<void> {
  await set(job.id, JSON.parse(JSON.stringify(job)), spots);
  stored.value++;
}

export async function listSpots(): Promise<SpotJob[]> {
  const ids = (await keys(spots)) as string[];
  const all = await Promise.all(ids.map(async (id) => SpotJob.safeParse(await get(id, spots))));
  return all.flatMap((r) => (r.success ? [r.data] : [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const stores = { handout: jobs, deck: decks, lecture: lectures, case: cases, spot: spots } as const;

/** The id of the Job a save was refused for, because another tab deleted it. A screen says so while it is in view. */
export const deleted = ref<string>();
export const DELETED = 'This Job was deleted in this browser, so nothing more is saved for it.';
export class JobDeleted extends Error {
  constructor() {
    super(DELETED);
  }
}

/**
 * Saves a Job over the one this browser stores, and refuses when none is: a Job another tab deleted must not come back
 * without its files. The check and the write are one transaction, so a delete falls wholly before or after it. The save
 * writers above also create a Job, so a Job's first save, and a test's seed, uses them.
 */
export async function updateJob(job: AnyJob): Promise<void> {
  const record = JSON.parse(JSON.stringify(job));
  const saved = await stores[job.kind]('readwrite', async (store) => {
    if (!(await promisifyRequest(store.count(job.id)))) return false;
    store.put(record, job.id);
    await promisifyRequest(store.transaction);
    return true;
  });
  stored.value++;
  if (saved) return;
  deleted.value = job.id;
  throw new JobDeleted();
}

/** For a save whose screen has no line of its own for a failure: the line above the screen already says the Job was deleted. */
export const unlessDeleted = (error: unknown): void => {
  if (!(error instanceof JobDeleted)) throw error;
};

/** What each kind of Job is called, the screen that opens it, and the title a person knows it by. */
export const JOB_KIND = { handout: 'Handout', deck: 'Deck', lecture: 'Lecture', case: 'Case', spot: 'Spot test' } as const;
export const JOB_SCREEN = { handout: '/handout', deck: '/tutoring', lecture: '/lecture', case: '/case', spot: '/spot' } as const;
/** Where a Job's screen is, as a Recent row links to it. */
export const jobTo = (job: AnyJob) => ({ path: JOB_SCREEN[job.kind], query: { job: job.id } });
export const jobTitle = (job: AnyJob) => (job.kind === 'deck' ? job.course : job.kind === 'case' ? (job.plan?.title ?? job.course) : job.title);

/** The Job a screen opens: the one its link names, else the newest. */
export const opened = <T extends { id: string }>(all: T[], id: unknown): T | undefined => all.find((j) => j.id === id) ?? all[0];

/** Every saved handout, deck, lecture, case and spot test, newest first. */
export async function listAllJobs(): Promise<AnyJob[]> {
  const all = [...(await listJobs()), ...(await listDecks()), ...(await listLectures()), ...(await listCases()), ...(await listSpots())];
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** A deck or case previewed here saved what its learner did in this origin's localStorage, under the Job's key (`deck-<id>:`, `case-<id>:`). It goes with the Job; Undo does not bring it back. */
function forgetPreview(job: AnyJob) {
  if (job.kind !== 'deck' && job.kind !== 'case') return;
  const prefix = `${job.kind}-${job.id}`.replace(/[^a-z0-9-]/gi, '-') + ':';
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
  } catch {
    // Storage that refuses this leaves a few small keys; the Job is deleted all the same.
  }
}

/**
 * Removes a Job of any kind and its stored files from this browser, under the lock every run of the Job takes. A Job
 * that a tab is running stays ('running'), and one that is no longer stored has nothing to put back ('gone'). Otherwise
 * the answer is the Undo: it puts back the Job as it was stored and the same files ('restored'). It writes nothing when
 * a Job with its id is stored again by then ('present'), or while another tab holds the lock ('locked'). When storage
 * refuses a write it throws, having put nothing back.
 */
export type Undo = () => Promise<'restored' | 'present' | 'locked'>;
export async function deleteJob(job: AnyJob): Promise<Undo | 'running' | 'gone'> {
  const store = stores[job.kind];
  const lock = `knowsis-job-${job.id}`;
  // One delete at a time, in this browser: two that overlapped would each find the other's Job still saved and keep the papers they share.
  const attempt = await inTurn('knowsis-delete', () => tryLock(lock, async () => {
    const record = await get(job.id, store);
    // The caller's copy may be older than the stored Job, so the files to remove are the ones either of them names,
    // except those another Job names: a block's past papers go with the last Job of the block.
    const now = AnyJob.safeParse(record);
    const others = new Set((await listAllJobs()).filter((other) => other.id !== job.id).flatMap(fileKeys));
    const names = [...new Set([...fileKeys(job), ...(now.success ? fileKeys(now.data) : [])])].filter((name) => !others.has(name));
    const kept = { job: record, names, files: await getMany(names, files) };
    await del(job.id, store);
    await delMany(names, files);
    stored.value++;
    return kept;
  }));
  if (attempt.locked) return 'running';
  const kept = attempt.value;
  if (kept.job === undefined) return 'gone';
  forgetPreview(job);
  return async () => {
    const back = await tryLock(lock, async () => {
      if ((await get(job.id, store)) !== undefined) return 'present' as const;
      try {
        await setMany(kept.names.flatMap((name, i): [string, unknown][] => (kept.files[i] === undefined ? [] : [[name, kept.files[i]]])), files);
        await set(job.id, kept.job, store);
        stored.value++;
      } catch (e) {
        // A write that storage refused partway leaves no file without its Job; the Undo can run again.
        await delMany(kept.names, files).catch(() => undefined);
        throw e;
      }
      return 'restored' as const;
    });
    return back.locked ? 'locked' : back.value;
  };
}

/** The Job and its stored files as one ZIP. A Job that uses the past papers of its block's first Job takes them in as its own. */
export async function exportJob(job: AnyJob): Promise<Blob> {
  const own = job.kind === 'handout' && job.papersAt ? { ...job, papersAt: undefined } : job;
  const owned = fileKeys(own);
  const bytes = new Map<string, Uint8Array>();
  for (const [i, key] of fileKeys(job).entries()) {
    const file = await storedBytes(key);
    if (file) bytes.set(owned[i]!, file);
  }
  return new Blob([packJob(own, bytes)], { type: 'application/zip' });
}

/**
 * Stores the Job and files of a Job ZIP, after the whole ZIP has been read and checked. When this browser already
 * holds a Job with the same id, `replace` decides: declining stores nothing and returns undefined; accepting replaces
 * the Job and its files, never merges.
 */
export async function importJob(zip: Blob, replace: (job: AnyJob) => boolean): Promise<AnyJob | undefined> {
  if (zip.size > MAX_BYTES) throw new Error(TOO_BIG);
  const { job, files: incoming } = unpackJob(new Uint8Array(await zip.arrayBuffer()));
  if ((await get(job.id, stores[job.kind])) && !replace(job)) return undefined;
  for (const [key, bytes] of incoming) await putFile(key, bytes);
  await set(job.id, job, stores[job.kind]);
  stored.value++;
  return job;
}
